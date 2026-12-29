import SwiftUI

/// "Debrid is offline": what happened, and the ways on. Over the player and over the list of streams.
struct DebridStopCard: View {
    let stop: DebridStop
    let inVideo: Bool
    /// There is a spot to go on from. A next episode that never began has none.
    var hasPlace = true
    var isBusy = false
    /// Changes with every new stop, also when it says the same.
    let id: UUID
    let again: () -> Void
    let other: () -> Void
    let without: () -> Void
    let close: () -> Void

    @State private var isBack = false
    @FocusState private var focus: DebridStop.Way?
    @Environment(\.theme) private var theme

    private var isChild: Bool { ParentalGate.isActive }

    var body: some View {
        let card = stop.card(isChild: isChild, isBack: isBack, hasPlace: inVideo && hasPlace)
        ZStack {
            Color.black.opacity(0.62).ignoresSafeArea()
            VStack(alignment: .leading, spacing: 12) {
                Text(card.title)
                    .font(Studio.on ? .studioTitle(34) : .harborTitle)
                    .foregroundStyle(theme.ink)
                    .accessibilityAddTraits(.isHeader)
                Text(card.text)
                    .font(Studio.on ? .studio(Studio.labelSize) : .harborBody).foregroundStyle(theme.inkMuted)
                    .lineSpacing(4).fixedSize(horizontal: false, vertical: true)
                HStack(spacing: 18) { buttons(card.ways) }
                    .padding(.top, 20)
                if card.ways.contains(.without) {
                    Text(DebridStop.addressNote)
                        .font(Studio.on ? .studio(Studio.metaSize) : .harborCaption).foregroundStyle(theme.inkMuted)
                        .fixedSize(horizontal: false, vertical: true)
                        .padding(.top, 10)
                }
            }
            .padding(44)
            .frame(width: 980, alignment: .leading)
            .studioPanel()
            .focusSection()
        }
        .onExitCommand(perform: close)
        // Asks quietly whether the service is there again. It only says so: the video never starts by itself.
        .task(id: id) {
            isBack = false
            // What had focus before lets go of it a moment after this appears.
            try? await Task.sleep(for: .milliseconds(80))
            focus = first
            guard stop.mayPass, !isChild else { return }
            while !Task.isCancelled {
                try? await Task.sleep(for: .seconds(15))
                guard !Task.isCancelled else { return }
                let back = await DebridHealth.outage() == nil
                guard !Task.isCancelled else { return }
                if back, focus == .without { focus = .again }
                withAnimation(.player(0.2)) { isBack = back }
            }
        }
    }

    private var first: DebridStop.Way { stop.kind != .missing ? .again : isChild ? .close : .other }

    @ViewBuilder private func buttons(_ ways: [DebridStop.Way]) -> some View {
        if ways.contains(.again) {
            row(isBack ? (inVideo && hasPlace ? "Resume" : "Play") : "Try again", .again, action: again)
        }
        if ways.contains(.other) { row("Pick another source", .other, action: other) }
        if ways.contains(.without) { row("Play without debrid", .without, action: without) }
        if ways.contains(.close) { row("Go back", .close, action: close) }
    }

    private func row(_ title: String, _ choice: DebridStop.Way, action: @escaping () -> Void) -> some View {
        // Not disabled while it works: that would throw focus out of the card.
        Button { if !isBusy { action() } } label: {
            HStack(spacing: 16) {
                Text(title)
                if isBusy, focus == choice { ProgressView() }
            }
        }
        .buttonStyle(HarborButtonStyle(choice == first ? .primary : .secondary))
        .focused($focus, equals: choice)
    }
}
