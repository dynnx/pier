import SwiftUI
import Observation

/// What "On now" shows, worked out when the lineup or the guide changes and looked at again every minute, never from a view body.
@MainActor
@Observable
final class LiveOnNowModel {
    private(set) var page = OnNow.Page()
    @ObservationIgnored private var listed: [OnNow.Listed] = []
    @ObservationIgnored private var index: [OnNow.Kind: [OnNow.Channel]] = [:]
    /// What this person has switched on: a favorite in a hidden group stays hidden here too.
    @ObservationIgnored private var shown: Set<String> = []
    @ObservationIgnored private var indexKey = ""

    /// `lineup` changes with the channels, `key` also with the guide, the favorites and the hour.
    func load(lineup: String) async {
        let store = IPTVStore.shared, guide = IPTVEPGStore.shared, now = Date()
        // News stays out of this page until the viewer asks for it. A favorite is the viewer's own choice, news or not.
        let news = AppSettings.shared[.liveShowNews], key = "\(lineup)|\(news)"
        if key != indexKey {
            let channels = store.channels
            let found = await Task.detached(priority: .userInitiated) {
                var index = OnNow.index(channels.map(OnNow.Channel.init))
                if !news { index[.news] = nil }
                return (index, Set(channels.map(\.id)))
            }.value
            guard !Task.isCancelled else { return }
            (index, shown, indexKey) = (found.0, found.1, key)
        }
        let mine = (store.favoriteChannels + store.recentChannels(limit: 20).filter { news || !LiveNews.matches($0) }).map(OnNow.Channel.init)
        let found = await OnNow.gather(index, mine: mine, shown: shown, at: now) { channel in
            store.channel(id: channel.id).map { guide.programmes(for: $0, from: now, to: now.addingTimeInterval(OnNow.window)).map(OnNow.Programme.init) } ?? []
        }
        guard !Task.isCancelled else { return }
        listed = found
        tick(now)
    }

    func tick(_ now: Date) {
        page = OnNow.page(listed, at: now, isChild: ParentalGate.isActive, before: page.lead)
    }
}

extension OnNow.Channel {
    init(_ channel: IPTVChannel) {
        self.init(id: channel.id, name: channel.name, group: channel.group, guideID: channel.tvgID, country: channel.attrs["tvg-country"])
    }
}

extension OnNow.Programme {
    init(_ programme: IPTVProgramme) {
        self.init(title: programme.title, summary: programme.summary, category: programme.category, icon: programme.icon,
                  start: programme.start, end: programme.end)
    }
}

/// The top of the room: the programme that leads, and beside it what else is on. The list's light turns the picture, a press plays.
struct LiveOnNowTop: View {
    let page: OnNow.Page
    let now: Date
    /// The playlist's own channel, for its sign and to play it.
    let channel: (OnNow.Playing) -> IPTVChannel?
    let play: (OnNow.Playing) -> Void
    let onGuide: () -> Void
    let details: (OnNow.Playing) -> Void
    let scope: LiveChannelScope
    @Environment(\.navigate) private var navigate
    @State private var shown: String?
    @FocusState private var lit: String?
    @Environment(\.theme) private var theme

    static let count = 6
    private static let height: CGFloat = 620

    private var items: [OnNow.Playing] { Array(page.lead.prefix(Self.count)) }
    private var top: OnNow.Playing? { items.first { $0.id == shown } ?? items.first }

    var body: some View {
        if let top {
            HStack(alignment: .top, spacing: 48) {
                VStack(alignment: .leading, spacing: 24) {
                    lead(top)
                    buttons(top)
                }
                .frame(maxWidth: .infinity)
                .focusSection()
                if items.count > 1 {
                    VStack(alignment: .leading, spacing: 6) { ForEach(items) { line($0) } }
                        .frame(width: 640)
                        .focusSection()
                }
            }
            .padding(.horizontal, Metrics.gutter)
            .onChange(of: lit) { _, id in if let id { withAnimation(.studio()) { shown = id } } }
        }
    }

    private func lead(_ item: OnNow.Playing) -> some View {
        ZStack(alignment: .bottomLeading) {
            theme.elevated
            if let art = item.current?.icon.flatMap(URL.init(string:)) {
                RemoteImage(url: art, maxPixel: 1400) { Color.clear }.id(art)
            } else if let own = channel(item) {
                LiveLogoTile(channel: own, padding: 150).padding(.bottom, 120)
            }
            LinearGradient(colors: [.clear, .black.opacity(0.86)], startPoint: UnitPoint(x: 0.5, y: 0.25), endPoint: .bottom)
            LinearGradient(colors: [.black.opacity(0.5), .clear], startPoint: .top, endPoint: UnitPoint(x: 0.5, y: 0.25))
            VStack(alignment: .leading, spacing: 14) {
                Text(item.current?.title ?? item.label.name).font(.studioTitle(50)).foregroundStyle(.white).lineLimit(2).minimumScaleFactor(0.7)
                if let summary = item.current?.summary, !summary.isEmpty {
                    Text(summary).font(.studio(Studio.labelSize)).foregroundStyle(.white.opacity(0.82)).lineLimit(2)
                }
                HStack(spacing: 18) {
                    Text(page.name(item.label)).foregroundStyle(.white).lineLimit(1)
                    if let current = item.current {
                        Text(LiveFormat.time(current.start))
                        if let progress = item.progress { StudioProgress(fraction: progress, height: 6).frame(width: 220) }
                        Text("\(LiveFormat.time(current.end)), \(OnNow.left(current, at: now))").fixedSize()
                    } else if let quality = item.label.quality { Text(quality) }
                }
                .font(.studio(Studio.metaSize)).monospacedDigit().foregroundStyle(.white.opacity(0.82))
            }
            .padding(32)
        }
        .overlay(alignment: .topLeading) {
            HStack(spacing: 12) {
                Circle().fill(theme.danger).frame(width: 10, height: 10)
                Text("Live now").foregroundStyle(.white)
                if item.shows != .other { Text(item.shows.title).foregroundStyle(.white.opacity(0.8)) }
            }
            .font(.studio(Studio.metaSize, .medium))
            .padding(28)
        }
        .frame(height: Self.height - 160)
        .clipShape(RoundedRectangle(cornerRadius: Studio.groupRadius, style: .continuous))
        .accessibilityElement(children: .combine)
    }

    private func buttons(_ item: OnNow.Playing) -> some View {
        HStack(spacing: 20) {
            Button { play(item) } label: { Label("Watch", systemImage: "play.fill") }
                .buttonStyle(HarborButtonStyle(.primary))
            Button(action: onGuide) { Text("TV guide") }
                .buttonStyle(HarborButtonStyle(.secondary))
            Button { details(item) } label: { Text("Details") }
                .buttonStyle(HarborButtonStyle(.secondary))
            if let next = OnNow.later(item, at: now, limit: 1).first {
                Text("\(LiveFormat.time(next.start))  \(next.title)").font(.studio(Studio.metaSize)).monospacedDigit().foregroundStyle(theme.inkMuted)
                    .lineLimit(1).padding(.leading, 10).accessibilityLabel("Next, \(LiveFormat.time(next.start)), \(next.title)")
            }
        }
        .frame(height: 80)
    }

    private func line(_ item: OnNow.Playing) -> some View {
        Button { play(item) } label: {
            HStack(spacing: 20) {
                if let own = channel(item) {
                    LiveLogoTile(channel: own, padding: 8).frame(width: 104, height: 64).clipShape(RoundedRectangle(cornerRadius: 8, style: .continuous))
                }
                VStack(alignment: .leading, spacing: 4) {
                    Text(item.current?.title ?? page.name(item.label)).font(.studio(Studio.labelSize, .medium)).foregroundStyle(theme.ink).lineLimit(1)
                    if item.current != nil { Text(page.name(item.label)).font(.studio(Studio.metaSize)).foregroundStyle(theme.inkMuted).lineLimit(1) }
                }
                Spacer(minLength: 0)
                if let current = item.current {
                    VStack(alignment: .trailing, spacing: 9) {
                        Text(OnNow.left(current, at: now)).font(.studio(Studio.metaSize)).monospacedDigit().foregroundStyle(theme.inkMuted).fixedSize()
                        if let progress = item.progress { StudioProgress(fraction: progress, height: 4).frame(width: 90) }
                    }
                }
            }
            .padding(.horizontal, 16)
            .frame(height: 94)
            .background(lit == item.id ? theme.raised : .clear, in: RoundedRectangle(cornerRadius: Studio.cardRadius, style: .continuous))
        }
        .buttonStyle(LiveLineStyle())
        .focused($lit, equals: item.id)
        .contextMenu { if let own = channel(item) { LiveChannelMenu(channel: own, scope: scope, navigate: navigate) } }
        .accessibilityElement(children: .combine)
    }
}

/// The light is the row's own background, so nothing grows over its neighbours.
private struct LiveLineStyle: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View { configuration.label.opacity(configuration.isPressed ? 0.7 : 1) }
}

/// What begins within the hour. A press opens the channel, where a reminder can be set.
struct LiveStartingSoonRail: View {
    let page: OnNow.Page
    let now: Date
    let open: (OnNow.Playing) -> Void
    @FocusState private var lit: String?
    @Environment(\.theme) private var theme

    var body: some View {
        VStack(alignment: .leading, spacing: Studio.headerGap) {
            RowHeader(title: "Starting soon")
            ScrollView(.horizontal) {
                LazyHStack(spacing: 14) {
                    ForEach(page.soon) { soon in
                        Button { open(soon.item) } label: {
                            VStack(alignment: .leading, spacing: 6) {
                                HStack(spacing: 12) {
                                    Text(LiveFormat.time(soon.programme.start)).foregroundStyle(theme.ink)
                                    Text(OnNow.until(soon.programme.start, at: now)).foregroundStyle(theme.inkMuted)
                                }
                                .font(.studio(Studio.metaSize, .medium)).monospacedDigit()
                                Text(soon.programme.title).font(.studio(Studio.labelSize, .medium)).foregroundStyle(theme.ink).lineLimit(1)
                                Text(page.name(soon.item.label)).font(.studio(Studio.metaSize)).foregroundStyle(theme.inkMuted).lineLimit(1)
                            }
                            .padding(18)
                            .frame(width: 370, alignment: .leading)
                            .background(lit == soon.id ? theme.raised : .clear, in: RoundedRectangle(cornerRadius: Studio.cardRadius, style: .continuous))
                        }
                        .buttonStyle(LiveLineStyle())
                        .focused($lit, equals: soon.id)
                        .accessibilityElement(children: .combine)
                    }
                }
                .padding(.horizontal, Metrics.gutter - 18)
            }
            .scrollClipDisabled()
        }
        .focusSection()
    }
}
