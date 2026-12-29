import SwiftUI

extension Route {
    static func ownChannel(_ id: String) -> Route { Route(id: "own-channel-" + id) { OwnChannelView(id: id) } }
}

/// "My channels" in the Live TV room: what each has on right now. A press tunes in.
struct OwnChannelRow: View {
    @State private var lookup = PageLookup()
    @State private var clock = LiveClock.shared

    var body: some View {
        let channels = OwnChannelShelf.channels
        Group {
            if !channels.isEmpty {
                CardRow(title: "My channels", items: channels, id: \.id) { OwnChannelCard(channel: $0, now: clock.now, lookup: lookup) }
            }
        }
        .dropsOnLeaving(lookup)
        .task(id: OwnChannelShelf.book) { await OwnChannelShelf.checkForChild() }
    }
}

@MainActor
private func tune(_ channel: OwnChannel, fromStart: Bool = false, _ lookup: PageLookup) {
    guard let tune = OwnTune(channel, now: OwnChannelShelf.now, fromStart: fromStart) else { return }
    lookup.start(channel.id, { await OwnChannelPlayback.start(tune) }) { answer in
        switch answer {
        case .plays(let request): PlayerPresenter.shared.play(request)
        case .nothing(let why): OwnChannelPlayback.say(why, on: channel.name)
        }
    }
}

private struct OwnChannelCard: View {
    let channel: OwnChannel
    let now: Date
    let lookup: PageLookup
    @Environment(\.navigate) private var navigate
    @Environment(\.theme) private var theme
    @State private var asksToDelete = false
    private static let size = LiveChannelCard.standardSize

    var body: some View {
        let slot = channel.slot(at: Int(now.timeIntervalSince1970 * 1000))
        let isTuning = lookup.id == channel.id
        VStack(alignment: .leading, spacing: Studio.on ? 20 : 14) {
            Button { tune(channel, lookup) } label: {
                ZStack {
                    theme.elevated
                    HStack(spacing: 20) {
                        OwnPoster(item: slot?.item, width: 92)
                        Text(channel.name).font(.studio(Studio.labelSize, .semibold)).foregroundStyle(theme.ink)
                            .multilineTextAlignment(.leading).lineLimit(3).minimumScaleFactor(0.7)
                        Spacer(minLength: 0)
                    }
                    .padding(.leading, 16).padding(.trailing, 14)
                    if isTuning { ZStack { Color.black.opacity(0.6); ProgressView() } } else {
                        CardMarks(progress: slot.map { max(0.01, $0.progress(at: now)) }, watched: false, badge: nil, rating: nil)
                    }
                }
                .frame(width: Self.size.width, height: Self.size.height)
            }
            .buttonStyle(CardButtonStyle())
            .accessibilityLabel("Watch \(channel.name). On now: \(slot?.title ?? "nothing")")
            .contextMenu {
                Button("Watch", systemImage: "play") { tune(channel, lookup) }
                Button("Watch from the start", systemImage: "backward.end") { tune(channel, fromStart: true, lookup) }
                Button("What's on", systemImage: "list.bullet") { navigate(.ownChannel(channel.id)) }
                Button("Delete", systemImage: "trash", role: .destructive) { asksToDelete = true }
            }
            StudioCardText(title: slot?.item.n ?? "Nothing on", detail: isTuning ? "Tuning in" : slot.map(detail), width: Self.size.width)
        }
        .ownChannelDeletion(channel, $asksToDelete)
    }

    private func detail(_ slot: OwnChannel.Slot) -> String {
        (slot.season == nil ? "" : slot.episodeLabel + ", ") + "until " + LiveFormat.time(slot.ends)
    }
}

private struct OwnPoster: View {
    let item: OwnChannel.Item?
    let width: CGFloat
    @Environment(\.theme) private var theme
    var body: some View {
        RemoteImage(url: item?.poster.flatMap(URL.init(string:)), maxPixel: width * 3) { theme.surface }
            .frame(width: width, height: width * 1.5).clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous)).accessibilityHidden(true)
    }
}

private extension View {
    func ownChannelDeletion(_ channel: OwnChannel, _ asks: Binding<Bool>, then: @escaping () -> Void = {}) -> some View {
        alert("Delete the channel \"\(channel.name)\"?", isPresented: asks) {
            Button("Delete", role: .destructive) { OwnChannelShelf.delete(channel.id); then() }
            Button("Cancel", role: .cancel) {}
        } message: { Text("It goes from all your devices. The films and shows stay.") }
    }
}

/// One channel: what is on, and what comes in the next day.
struct OwnChannelView: View {
    let id: String
    @State private var lookup = PageLookup()
    @State private var clock = LiveClock.shared
    @State private var asksToDelete = false
    @Environment(\.theme) private var theme
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        Group {
            if let channel = OwnChannelShelf.channels.first(where: { $0.id == id }) { page(channel) } else {
                StatusView(symbol: "tv.slash", title: "This channel is gone", message: "It was deleted, maybe on another device.")
            }
        }
        .liveClockActive()
        .dropsOnLeaving(lookup)
    }

    private func page(_ channel: OwnChannel) -> some View {
        let at = Int(clock.now.timeIntervalSince1970 * 1000), slots = channel.slots(from: at, to: at + 24 * 3_600_000)
        return ScrollView {
            LazyVStack(alignment: .leading, spacing: 14) {
                Text(channel.name).font(.studioTitle(Studio.titleSize)).foregroundStyle(theme.ink).accessibilityAddTraits(.isHeader)
                if let on = slots.first {
                    HStack(alignment: .center, spacing: 44) {
                        OwnPoster(item: on.item, width: 220)
                        VStack(alignment: .leading, spacing: 14) {
                            Text(on.item.n).font(.studio(42, .semibold)).foregroundStyle(theme.ink).lineLimit(2)
                            Text((on.season == nil ? "" : on.episodeLabel + ", ") + "\(LiveFormat.time(on.starts)) to \(LiveFormat.time(on.ends))")
                                .font(.studio(Studio.labelSize)).foregroundStyle(theme.inkMuted)
                            StudioProgress(fraction: on.progress(at: clock.now), height: 6).frame(width: 420)
                            HStack(spacing: 16) {
                                Button { tune(channel, lookup) } label: {
                                    if lookup.id == nil { Label("Watch", systemImage: "play.fill") } else { Text("Tuning in") }
                                }
                                .buttonStyle(HarborButtonStyle(.primary, compact: true))
                                Button("Watch from the start") { tune(channel, fromStart: true, lookup) }.buttonStyle(HarborButtonStyle(.secondary, compact: true))
                                Button("Delete") { asksToDelete = true }.buttonStyle(HarborButtonStyle(.secondary, compact: true))
                            }
                            .padding(.top, 14)
                            .focusSection()
                        }
                    }
                    .padding(.top, 20)
                }
                Text("Up next").font(.harborRowTitle).foregroundStyle(theme.ink).padding(.top, 40).accessibilityAddTraits(.isHeader)
                ForEach(slots.dropFirst().prefix(40), id: \.start) { OwnSlotLine(slot: $0, now: clock.now) }
                Text("Change a channel in Pier on your iPhone or computer.").font(.studio(Studio.metaSize)).foregroundStyle(theme.inkSubtle).padding(.top, 20)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.horizontal, Metrics.gutter)
            .padding(.top, Metrics.pageTop(70))
            .padding(.bottom, 100)
        }
        .ownChannelDeletion(channel, $asksToDelete) { dismiss() }
    }
}

/// Takes the light, so that the list can be read to its end with the remote.
private struct OwnSlotLine: View {
    let slot: OwnChannel.Slot
    let now: Date
    @FocusState private var isLit: Bool
    @Environment(\.theme) private var theme

    var body: some View {
        let isToday = Calendar.current.isDate(slot.starts, inSameDayAs: now)
        HStack(spacing: 30) {
            Text(isToday ? LiveFormat.time(slot.starts) : slot.starts.formatted(.dateTime.weekday(.abbreviated).hour().minute()))
                .monospacedDigit().foregroundStyle(theme.inkMuted).frame(width: 230, alignment: .leading)
            Text(slot.item.n).foregroundStyle(theme.ink).lineLimit(1)
            if slot.season != nil { Text(slot.episodeLabel).foregroundStyle(theme.inkMuted).fixedSize() }
            Spacer(minLength: 0)
        }
        .font(.studio(Studio.labelSize))
        .padding(.horizontal, 24).padding(.vertical, 16)
        .background(isLit ? theme.elevated : .clear, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
        .padding(.horizontal, -24)
        .focusable()
        .focused($isLit)
        .accessibilityElement(children: .combine)
    }
}
