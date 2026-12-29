import SwiftUI

/// A video that waits because debrid didn't play it.
struct DebridPause {
    var stop: DebridStop
    var source: PlaybackSource?
    /// Another source was picked while this video played fine, which can simply go on.
    var overVideo = false
    var wasPlaying = false
    var isBusy = false
}

extension PlayerViewModel {
    /// Pauses, keeps the spot and says what happened. `source` is the one that would be opened again.
    func showDebridStop(_ stop: DebridStop, source: PlaybackSource? = nil) {
        _ = DebridStore.shared.takeNotice()     // the card says it
        let source = source ?? sources.first { $0.id == currentSourceID }
        let overVideo = debridPause?.overVideo ?? (phase == .playing && isReady && source?.id != currentSourceID)
        let wasPlaying = debridPause?.wasPlaying ?? !isPaused
        debridMiss = nil
        stallTask?.cancel()
        if position > 1 { reportProgress(force: true) }
        pause()
        debridPause = DebridPause(stop: stop, source: source, overVideo: overVideo, wasPlaying: wasPlaying)
        if !overVideo { fail(stop.title) } else { Haptics.warn() }
    }

    /// What plays came from debrid and broke off: asks whether the service is still there. Returns false when it
    /// didn't come from debrid; otherwise the card is shown, or `otherwise` runs when the service answers.
    func pauseIfDebridIsDown(else otherwise: @escaping () -> Void) -> Bool {
        guard !isLive, DebridStore.shared.gave(currentURL) else { return false }
        let url = currentURL
        isBuffering = true
        debridCheck?.cancel()
        debridCheck = Task { [weak self] in
            let kind = await DebridStore.shared.outage()
            guard let self, !Task.isCancelled, !self.closed, self.currentURL == url, self.debridPause == nil else { return }
            self.isBuffering = false
            if let kind { self.showDebridStop(DebridStop(kind)) } else { otherwise() }
        }
        return true
    }

    /// "Try again", "Resume" and "Play without debrid". The yes counts for this one video.
    func goOnAfterDebrid(withoutDebrid: Bool = false) {
        guard let pause = debridPause, !pause.isBusy else { return }
        guard let source = pause.source else {
            return beginLoad(url: currentURL, headers: currentHeaders, start: place > 1 ? place : request.resumeAt)
        }
        debridPause?.isBusy = true
        switchingSourceID = nil
        triedSourceIDs = []
        switchSource(source, withoutDebrid: withoutDebrid)
    }

    /// Back to the video that was playing.
    func forgetDebridStop() {
        guard let pause = debridPause else { return }
        sourceTask?.cancel()
        switchingSourceID = nil
        debridPause = nil
        if pause.wasPlaying { play() }
    }
}

/// "Debrid is offline": what happened, and the ways on. Over the player and over the list of streams.
struct DebridStopCard: View {
    let stop: DebridStop
    let inVideo: Bool
    /// There is a spot to go on from. A next episode that never began has none.
    var hasPlace = true
    var isBusy = false
    let again: () -> Void
    var other: (() -> Void)?
    let without: () -> Void
    let close: () -> Void
    @State private var isBack = false
    private var isChild: Bool { KidsGate.isActive }

    var body: some View {
        let card = stop.card(isChild: isChild, isBack: isBack, hasPlace: inVideo && hasPlace, hasOthers: other != nil)
        ZStack {
            Color.black.opacity(0.62).ignoresSafeArea()
                .contentShape(Rectangle())
                .onTapGesture {}
            VStack(spacing: 0) {
                Text(card.title)
                    .font(Studio.on ? .title3.weight(.semibold) : .display(22, weight: .semibold))
                    .foregroundStyle(Color.ink)
                    .accessibilityAddTraits(.isHeader)
                Text(card.text)
                    .font(.subheadline).foregroundStyle(Color.inkMuted)
                    .fixedSize(horizontal: false, vertical: true)
                    .padding(.top, 6)
                VStack(spacing: 8) { buttons(card.ways) }
                    .padding(.top, 18)
                    .disabled(isBusy)
                if card.ways.contains(.without) {
                    Text(DebridStop.addressNote)
                        .font(.footnote).foregroundStyle(Color.inkSubtle)
                        .fixedSize(horizontal: false, vertical: true)
                        .padding(.top, 12)
                }
            }
            .multilineTextAlignment(.center)
            .padding(22)
            .frame(maxWidth: 360)
            .background(Color.surface, in: RoundedRectangle(cornerRadius: Studio.on ? 14 : Radius.lg, style: .continuous))
            .padding(20)
        }
        .overlay(alignment: .topLeading) {
            // A child's card has its own.
            if inVideo, !isChild {
                Button(action: close) {
                    Image(systemName: "xmark").font(.system(size: 17, weight: .semibold)).foregroundStyle(Color.ink)
                        .frame(width: 44, height: 44).contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .padding(.horizontal, 12)
                .accessibilityLabel("Close")
            }
        }
        .environment(\.colorScheme, .dark)
        .accessibilityAddTraits(.isModal)
        // Asks quietly whether the service is there again. It only says so: the video never starts by itself.
        .task(id: stop) {
            isBack = false
            guard stop.mayPass, !isChild else { return }
            while !Task.isCancelled {
                try? await Task.sleep(for: .seconds(15))
                guard !Task.isCancelled else { return }
                let outage = await DebridStore.shared.outage()
                guard !Task.isCancelled else { return }
                withAnimation(.easeInOut(duration: 0.2)) { isBack = outage == nil }
            }
        }
    }

    @ViewBuilder private func buttons(_ ways: [DebridStop.Way]) -> some View {
        if ways.contains(.again) {
            row(isBack ? (inVideo && hasPlace ? "Resume" : "Play") : "Try again", main: true, busy: isBusy, action: again)
        }
        if ways.contains(.other), let other { row("Pick another source", main: stop.kind == .missing, action: other) }
        if ways.contains(.without) { row("Play without debrid", busy: isBusy && stop.kind == .missing, action: without) }
        if ways.contains(.close) { row(inVideo ? "Close" : "Back", main: stop.kind == .missing, action: close) }
    }

    private func row(_ title: String, main: Bool = false, busy: Bool = false, action: @escaping () -> Void) -> some View {
        let button = Button(action: action) {
            ZStack {
                Text(title).opacity(busy ? 0 : 1)
                if busy { ProgressView().tint(main ? Color.inkMuted : Color.ink) }
            }
            .frame(maxWidth: Studio.on ? nil : .infinity)
        }
        .accessibilityLabel(title)
        return Group {
            if Studio.on {
                button.buttonStyle(.studio(main ? .primary : .secondary, size: .large, fill: true))
            } else if main {
                button.buttonStyle(PrimaryPillStyle())
            } else {
                button.buttonStyle(GlassPillStyle())
            }
        }
    }
}
