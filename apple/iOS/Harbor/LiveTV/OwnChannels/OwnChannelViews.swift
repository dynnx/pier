import SwiftUI

/// Where the own channels can take a person from Live TV.
enum OwnChannelPlace: Hashable, Identifiable {
    case all, channel(String)
    var id: Self { self }
}

/// "My channels" on top of Live TV: what each has on right now. A tap tunes in.
struct OwnChannelStrip: View {
    let now: Date
    let tuner: OwnTuner
    let open: (OwnChannelPlace) -> Void
    @State private var deleting: OwnChannel?
    private var store: OwnChannelStore { .shared }
    @ScaledMetric(relativeTo: .body) private var width: CGFloat = 236

    var body: some View {
        let channels = store.channels
        VStack(alignment: .leading, spacing: 2) {
            if !channels.isEmpty {
                Button { open(.all) } label: {
                    HStack(spacing: 5) {
                        Text("My channels").font(.studio(Studio.labelSize, .semibold)).foregroundStyle(Color.ink)
                        Image(systemName: "chevron.right").font(.system(size: 11, weight: .semibold)).foregroundStyle(Color.inkSubtle)
                    }
                    .frame(minHeight: 44).contentShape(Rectangle())
                }
                .buttonStyle(StudioDimStyle())
                .accessibilityLabel("My channels").accessibilityHint("Shows them all")
                .padding(.horizontal, Spacing.page)
                ScrollView(.horizontal) {
                    HStack(alignment: .top, spacing: 18) { ForEach(channels) { card($0) } }.padding(.horizontal, Spacing.page)
                }
                .scrollIndicators(.hidden)
                .padding(.bottom, 10)
            }
        }
        .task(id: store.book) { await store.checkForChild() }
        .ownChannelDeletion($deleting)
    }

    private func card(_ channel: OwnChannel) -> some View {
        let slot = channel.slot(at: Int(now.timeIntervalSince1970 * 1000))
        return Button { tuner.tune(channel) } label: {
            HStack(spacing: 11) {
                OwnPoster(item: slot?.item, width: 44)
                VStack(alignment: .leading, spacing: 3) {
                    Text(channel.name).font(.studio(Studio.metaSize)).foregroundStyle(Color.inkMuted).lineLimit(1)
                    Text(slot?.title ?? "Nothing on").font(.studio(Studio.labelSize, .medium)).foregroundStyle(Color.ink).lineLimit(1)
                    if let slot { StudioProgressLine(fraction: slot.progress(at: now), height: 2.5).padding(.top, 5) }
                }
            }
            .frame(width: min(width, 340), alignment: .leading).contentShape(Rectangle())
        }
        .buttonStyle(StudioDimStyle())
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("Watch \(channel.name). On now: \(slot?.title ?? "nothing")")
        .accessibilityAddTraits(.isButton)
        .contextMenu { OwnChannelMenu(channel: channel, tuner: tuner, open: open) { deleting = channel } }
    }
}

struct OwnPoster: View {
    let item: OwnChannel.Item?
    let width: CGFloat
    var body: some View {
        RemoteImage(url: item?.poster.flatMap(URL.init(string:)), maxPoints: width * 1.5) { Color.raised }
            .frame(width: width, height: width * 1.5)
            .clipShape(RoundedRectangle(cornerRadius: 6, style: .continuous))
            .accessibilityHidden(true)
    }
}

private struct OwnChannelMenu: View {
    let channel: OwnChannel
    let tuner: OwnTuner
    let open: (OwnChannelPlace) -> Void
    let delete: () -> Void
    var body: some View {
        Button("Watch", systemImage: "play") { tuner.tune(channel) }
        Button("Watch from the start", systemImage: "backward.end") { tuner.tune(channel, fromStart: true) }
        Button("What's on", systemImage: "list.bullet") { open(.channel(channel.id)) }
        Button("Delete", systemImage: "trash", role: .destructive, action: delete)
    }
}

extension View {
    func ownChannelDeletion(_ channel: Binding<OwnChannel?>, then: @escaping () -> Void = {}) -> some View {
        alert("Delete the channel \"\(channel.wrappedValue?.name ?? "")\"?", isPresented: Binding(get: { channel.wrappedValue != nil }, set: { if !$0 { channel.wrappedValue = nil } }), presenting: channel.wrappedValue) { gone in
            Button("Delete", role: .destructive) { OwnChannelStore.shared.delete(gone.id); then() }
            Button("Cancel", role: .cancel) {}
        } message: { _ in Text("It goes from all your devices. The films and shows stay.") }
    }
}

/// All own channels, and the way to a new one.
struct OwnChannelsView: View {
    @State private var tuner = OwnTuner()
    @State private var place: OwnChannelPlace?
    @State private var isMaking = false
    @State private var deleting: OwnChannel?
    private var store: OwnChannelStore { .shared }

    var body: some View {
        TimelineView(.everyMinute) { time in
            ScrollView {
                LazyVStack(alignment: .leading, spacing: 4) {
                    StudioPageHeader(title: "My channels", count: store.channels.count).padding(.top, 6).padding(.bottom, 12)
                    if store.channels.isEmpty {
                        StudioEmpty(title: "No channels yet", message: "Choose films and shows, and Pier plays them around the clock like a TV channel.",
                                    actionTitle: "New channel") { isMaking = true }
                    }
                    ForEach(store.channels) { row($0, time.date) }.padding(.horizontal, Spacing.page)
                }
                .padding(.bottom, 32)
            }
        }
        .studioBarTitle("My channels")
        .harborBackground()
        .toolbar {
            ToolbarItem(placement: .topBarTrailing) { Button("New channel", systemImage: "plus") { isMaking = true }.disabled(store.isFull) }
        }
        .navigationDestination(item: $place) { if case .channel(let id) = $0 { OwnChannelView(id: id) } }
        .sheet(isPresented: $isMaking) { OwnChannelEditor(channel: nil) }
        .task(id: store.book) { await store.checkForChild() }
        .ownChannelDeletion($deleting)
        .ownTuning(tuner)
    }

    private func row(_ channel: OwnChannel, _ now: Date) -> some View {
        let slot = channel.slot(at: Int(now.timeIntervalSince1970 * 1000))
        return Button { place = .channel(channel.id) } label: {
            StudioRow(title: channel.name, detail: slot.map { "\($0.title), until \($0.ends.formatted(date: .omitted, time: .shortened))" } ?? "Nothing on") {
                OwnPoster(item: slot?.item, width: 44)
            } trailing: {
                Image(systemName: "chevron.right").font(.system(size: 13, weight: .medium)).foregroundStyle(Color.inkSubtle).accessibilityHidden(true)
            }
        }
        .buttonStyle(StudioDimStyle())
        .accessibilityElement(children: .combine)
        .contextMenu { OwnChannelMenu(channel: channel, tuner: tuner, open: { place = $0 }) { deleting = channel } }
    }
}

/// One channel: what is on, and what comes in the next day.
struct OwnChannelView: View {
    let id: String
    @State private var tuner = OwnTuner()
    @State private var isEditing = false
    @State private var deleting: OwnChannel?
    @Environment(\.dismiss) private var dismiss
    private var channel: OwnChannel? { OwnChannelStore.shared.channels.first { $0.id == id } }

    var body: some View {
        Group {
            if let channel {
                TimelineView(.everyMinute) { OwnChannelPage(channel: channel, now: $0.date, tune: { tuner.tune(channel, fromStart: $0) }) }
                    .toolbar {
                        ToolbarItem(placement: .topBarTrailing) {
                            Menu {
                                Button("Edit", systemImage: "pencil") { isEditing = true }
                                Button("Delete", systemImage: "trash", role: .destructive) { deleting = channel }
                            } label: { Label("More", systemImage: "ellipsis") }
                        }
                    }
            } else {
                StudioEmpty(title: "This channel is gone", message: "It was deleted, maybe on another device.").frame(maxHeight: .infinity)
            }
        }
        .harborBackground()
        .sheet(isPresented: $isEditing) { OwnChannelEditor(channel: channel) }
        .ownChannelDeletion($deleting) { dismiss() }
        .ownTuning(tuner)
    }
}

struct OwnChannelPage: View {
    let channel: OwnChannel
    let now: Date
    let tune: (_ fromStart: Bool) -> Void

    var body: some View {
        let at = Int(now.timeIntervalSince1970 * 1000), slots = channel.slots(from: at, to: at + 24 * 3_600_000)
        ScrollView {
            LazyVStack(alignment: .leading, spacing: 0) {
                if let on = slots.first { lead(on).padding(.bottom, 30) } else {
                    StudioEmpty(title: "Nothing on", message: "Edit the channel and add films or shows.")
                }
                if slots.count > 1 {
                    StudioSectionTitle("Up next").padding(.bottom, 6)
                    if let change = channel.lineups.last?.since, change > at {
                        Text("Your changes start at \(Date(timeIntervalSince1970: Double(change) / 1000).formatted(date: .omitted, time: .shortened)).")
                            .font(.studio(Studio.metaSize)).foregroundStyle(Color.inkMuted).padding(.horizontal, Spacing.page).padding(.bottom, 6)
                    }
                    ForEach(slots.dropFirst().prefix(60), id: \.start) { line($0, before: now) }
                }
            }
            .frame(maxWidth: 720).frame(maxWidth: .infinity)
            .padding(.bottom, 32)
        }
        .studioBarTitle(channel.name)
    }

    private func lead(_ slot: OwnChannel.Slot) -> some View {
        VStack(alignment: .leading, spacing: 20) {
            StudioPageHeader(title: channel.name)
            HStack(alignment: .center, spacing: 18) {
                OwnPoster(item: slot.item, width: 104)
                VStack(alignment: .leading, spacing: 6) {
                    Text(slot.item.n).font(.studio(Studio.sectionSize, .semibold)).foregroundStyle(Color.ink).fixedSize(horizontal: false, vertical: true)
                    if slot.season != nil { Text(slot.episodeLabel).font(.studio(Studio.labelSize)).foregroundStyle(Color.inkMuted) }
                    Text("\(slot.starts.formatted(date: .omitted, time: .shortened)) to \(slot.ends.formatted(date: .omitted, time: .shortened))")
                        .font(.studio(Studio.labelSize)).foregroundStyle(Color.inkMuted)
                    StudioProgressLine(fraction: slot.progress(at: now)).padding(.top, 8)
                }
            }
            .accessibilityElement(children: .combine)
            .padding(.horizontal, Spacing.page)
            ButtonRow(mayWrap: true, alignment: .leading) {
                Button { tune(false) } label: { Label("Watch", systemImage: "play.fill") }.buttonStyle(.studio(.primary))
                Button("Watch from the start") { tune(true) }.buttonStyle(.studio())
            }
            .padding(.horizontal, Spacing.page)
        }
        .padding(.top, 6)
    }

    private func line(_ slot: OwnChannel.Slot, before now: Date) -> some View {
        let isToday = Calendar.current.isDate(slot.starts, inSameDayAs: now)
        return HStack(alignment: .firstTextBaseline, spacing: 14) {
            Text(slot.starts.formatted(isToday ? .dateTime.hour().minute() : .dateTime.weekday(.abbreviated).hour().minute()))
                .font(.studio(Studio.metaSize)).monospacedDigit().foregroundStyle(Color.inkMuted).frame(minWidth: 88, alignment: .leading)
            VStack(alignment: .leading, spacing: 2) {
                Text(slot.item.n).font(.studio(Studio.bodySize, .medium)).foregroundStyle(Color.ink)
                if slot.season != nil { Text(slot.episodeLabel).font(.studio(Studio.metaSize)).foregroundStyle(Color.inkMuted) }
            }
            Spacer(minLength: 0)
        }
        .padding(.vertical, 9)
        .padding(.horizontal, Spacing.page)
        .accessibilityElement(children: .combine)
    }
}
