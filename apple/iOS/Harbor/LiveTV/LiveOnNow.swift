import SwiftUI

/// What "On now" shows, worked out when the channels or the guide change and looked at again every minute.
@MainActor
@Observable
final class LiveOnNowModel {
    private(set) var page = OnNow.Page()
    private(set) var isReady = false
    @ObservationIgnored private var listed: [OnNow.Listed] = []
    @ObservationIgnored private var index: [OnNow.Kind: [OnNow.Channel]] = [:]
    /// What this person has switched on: a favorite in a hidden group stays hidden here too.
    @ObservationIgnored private var shown: Set<String> = []
    @ObservationIgnored private var indexKey = ""

    /// Everything that changes which channels the page works with. An hour is as long as a guide's slice stays fresh enough.
    static func key(_ store: LiveTVStore, now: Date) -> String {
        "\(store.catalogRevision)|\(store.guideRevision)|\(store.favouritesRevision)|\(store.country ?? "")|\(store.hiddenGroups.hashValue)|\(Int(now.timeIntervalSince1970) / 3600)"
    }

    func load(_ store: LiveTVStore) async {
        let now = Date(), key = "\(store.catalogRevision)|\(store.country ?? "")|\(store.hiddenGroups.hashValue)"
        if key != indexKey {
            let channels = await store.channels(for: .all, search: "")
            let found = await Task.detached(priority: .userInitiated) { (OnNow.index(channels.map(OnNow.Channel.init)), Set(channels.map(\.id))) }.value
            guard !Task.isCancelled else { return }
            (index, shown, indexKey) = (found.0, found.1, key)
        }
        let mine = (store.favouriteOrder + store.recentIDs).compactMap { store.catalog.channel($0) }.map(OnNow.Channel.init)
        let found = await OnNow.gather(index, mine: mine, shown: shown, at: now) { channel in
            store.catalog.channel(channel.id).map { OnNow.Programme.near(store.programmes(for: $0), now) } ?? []
        }
        guard !Task.isCancelled else { return }
        listed = found
        tick(now)
        isReady = true
    }

    /// An account without a full guide is asked what these are showing, a few at a time.
    func ask(_ store: LiveTVStore) async {
        while !isReady || store.isGuideLoading {
            do { try await Task.sleep(for: .milliseconds(300)) } catch { return }
        }
        let channels = listed.prefix(120).compactMap { store.catalog.channel($0.channel.id) }.filter { $0.streamID != nil }
        await withTaskGroup(of: Void.self) { group in
            var waiting = channels.makeIterator()
            func next() { if let channel = waiting.next() { group.addTask { await store.loadShortGuideIfNeeded(for: channel) } } }
            for _ in 0..<4 { next() }
            for await _ in group where !Task.isCancelled { next() }
        }
    }

    func tick(_ now: Date) {
        page = OnNow.page(listed, at: now, isChild: KidsGate.isActive, before: page.lead)
    }
}

extension OnNow.Channel {
    init(_ channel: LiveChannel) {
        self.init(id: channel.id, name: channel.name, group: channel.group, guideID: channel.tvgID, country: channel.country)
    }
}

extension OnNow.Programme {
    init(_ programme: EPGProgramme) {
        self.init(title: programme.title, summary: programme.desc, category: programme.category, icon: programme.icon,
                  start: programme.startDate, end: programme.endDate)
    }

    /// What is on and what comes in the next hours.
    static func near(_ list: [EPGProgramme], _ now: Date) -> [OnNow.Programme] {
        let from = Int(now.timeIntervalSince1970), until = from + Int(OnNow.window)
        // In time order: find the first that has not ended, without reading a week of it.
        var low = 0, high = list.count
        while low < high {
            let middle = (low + high) / 2
            if list[middle].end <= from { low = middle + 1 } else { high = middle }
        }
        return list[low...].prefix { $0.start < until }.map(OnNow.Programme.init)
    }
}

/// Live TV, "On now": led by programmes, not by channels.
struct LiveOnNowView: View {
    @Binding var isCollapsed: Bool
    let play: (LiveChannel, [LiveChannel]) -> Void
    let details: (LiveChannel, [LiveChannel]) -> Void
    @State private var store = LiveTVStore.shared
    @State private var model = LiveOnNowModel()
    @State private var now = Date()

    var body: some View {
        ScrollView {
            if model.page.isEmpty {
                if store.isLoading || !model.isReady { LiveOnNowSkeleton() } else {
                    StudioEmpty(title: "Nothing on now", message: KidsGate.isActive ? "No children's channels were found." : "No channels are switched on in Sources.")
                }
            } else {
                OnNowPageView(page: model.page, now: now, logo: { store.catalog.channel($0.id)?.logo },
                              play: { item, list in open(item, list, play) }, details: { item, list in open(item, list, details) })
            }
        }
        .liveHeaderCollapse($isCollapsed)
        .refreshable { await store.refreshAll() }
        .task(id: LiveOnNowModel.key(store, now: now)) { await model.load(store) }
        .task(id: "\(store.catalogRevision)|\(store.isGuideLoading)|\(Int(now.timeIntervalSince1970) / 1800)") { await model.ask(store) }
        .task {
            while !Task.isCancelled {
                try? await Task.sleep(for: .seconds(30))
                now = Date()
                model.tick(now)
            }
        }
    }

    private func open(_ item: OnNow.Playing, _ list: [OnNow.Playing], _ action: (LiveChannel, [LiveChannel]) -> Void) {
        guard let channel = store.catalog.channel(item.id) else { return }
        action(channel, list.compactMap { store.catalog.channel($0.id) })
    }
}

/// The page itself, from what it is given.
struct OnNowPageView: View {
    let page: OnNow.Page
    let now: Date
    let logo: (OnNow.Channel) -> String?
    let play: (OnNow.Playing, [OnNow.Playing]) -> Void
    let details: (OnNow.Playing, [OnNow.Playing]) -> Void
    @State private var shown: String?
    @Environment(\.horizontalSizeClass) private var width
    @Environment(\.verticalSizeClass) private var height

    /// A phone on its side: the picture stays low enough to see what is under and beside it.
    private var isLow: Bool { height == .compact }
    private var top: OnNow.Playing? { page.top.first { $0.id == shown } ?? page.top.first }

    var body: some View {
        VStack(alignment: .leading, spacing: 30) {
            if width == .regular || isLow {
                HStack(alignment: .top, spacing: 24) {
                    lead.frame(maxWidth: .infinity)
                    beside.frame(width: isLow ? 280 : 320)
                }
                .padding(.horizontal, Spacing.page)
            } else {
                lead.padding(.horizontal, Spacing.page)
                beside.padding(.horizontal, Spacing.page)
            }
            if !page.soon.isEmpty { soon }
            ForEach(page.rows) { row($0) }
        }
        .padding(.top, 14)
        .padding(.bottom, 32)
    }

    // MARK: The big one

    @ViewBuilder private var lead: some View {
        if let top {
            ScrollView(.horizontal) {
                HStack(alignment: .top, spacing: 12) {
                    ForEach(page.top) { card($0).containerRelativeFrame(.horizontal) }
                }
                .scrollTargetLayout()
                .fixedSize(horizontal: false, vertical: true)
            }
            .scrollIndicators(.hidden)
            .scrollTargetBehavior(.viewAligned)
            .scrollPosition(id: $shown)
            .scrollDisabled(page.top.count < 2)
            .overlay(alignment: .topTrailing) { if page.top.count > 1 { strokes(top) } }
        }
    }

    private func card(_ top: OnNow.Playing) -> some View {
        VStack(alignment: .leading, spacing: 0) {
            Button { play(top, page.lead) } label: { picture(top) }
                .buttonStyle(StudioDimStyle())
                .accessibilityElement(children: .ignore)
                .accessibilityLabel("Watch \(top.current?.title ?? page.name(top.label)) on \(page.name(top.label))")
                .accessibilityAddTraits(.isButton)
            VStack(alignment: .leading, spacing: 12) {
                HStack(alignment: .center, spacing: 12) {
                    VStack(alignment: .leading, spacing: 3) {
                        Text(page.name(top.label)).font(.studio(Studio.bodySize, .medium)).foregroundStyle(Color.ink).lineLimit(1)
                        if let current = top.current {
                            Text("\(clock(current.start)) to \(clock(current.end)), \(OnNow.left(current, at: now))")
                                .font(.studio(Studio.metaSize)).monospacedDigit().foregroundStyle(Color.inkMuted)
                        } else if let quality = top.label.quality {
                            Text(quality).font(.studio(Studio.metaSize)).foregroundStyle(Color.inkMuted)
                        }
                    }
                    Spacer(minLength: 0)
                    Button("Watch") { play(top, page.lead) }.buttonStyle(.studio(.primary))
                }
                let later = OnNow.later(top, at: now, limit: 3)
                if !later.isEmpty {
                    VStack(alignment: .leading, spacing: 8) {
                        ForEach(later, id: \.start) { programme in
                            HStack(alignment: .firstTextBaseline, spacing: 12) {
                                Text(clock(programme.start)).monospacedDigit().foregroundStyle(Color.inkSubtle).frame(minWidth: 64, alignment: .leading)
                                Text(programme.title).foregroundStyle(Color.inkMuted).lineLimit(1)
                            }
                            .font(.studio(Studio.labelSize))
                        }
                    }
                    .accessibilityElement(children: .combine)
                }
            }
            .padding(16)
        }
        .frame(maxHeight: .infinity, alignment: .top)
        .background(Color.surface)
        .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
        .contextMenu { Button("Channel details", systemImage: "info.circle") { details(top, page.lead) } }
    }

    private func picture(_ item: OnNow.Playing) -> some View {
        Color.elevated
            .aspectRatio(isLow ? 2.4 : 16.0 / 9.0, contentMode: .fit)
            .overlay {
                if let icon = item.current?.icon.flatMap(URL.init(string:)) {
                    RemoteImage(url: icon) { Color.elevated }.scaledToFill()
                } else {
                    ChannelLogo(url: logo(item.channel), name: item.label.name, size: 96, width: 150).padding(.bottom, 60)
                }
            }
            .clipped()
            .overlay { LinearGradient(colors: [.clear, .black.opacity(0.8)], startPoint: UnitPoint(x: 0.5, y: 0.35), endPoint: .bottom) }
            .overlay(alignment: .top) { LinearGradient(colors: [.black.opacity(0.55), .clear], startPoint: .top, endPoint: .bottom).frame(height: 60) }
            .overlay(alignment: .topLeading) {
                HStack(spacing: 7) {
                    Circle().fill(Color.danger).frame(width: 7, height: 7)
                    Text("Live").font(.studio(Studio.metaSize, .semibold)).foregroundStyle(.white)
                    if item.shows != .other { Text(item.shows.title).font(.studio(Studio.metaSize)).foregroundStyle(.white.opacity(0.8)) }
                }
                .padding(14)
            }
            .overlay(alignment: .bottomLeading) {
                VStack(alignment: .leading, spacing: 8) {
                    Text(item.current?.title ?? item.label.name).font(.studio(24, .semibold)).foregroundStyle(.white).lineLimit(2).minimumScaleFactor(0.8)
                    if let summary = item.current?.summary, !summary.isEmpty {
                        Text(summary).font(.studio(Studio.metaSize)).foregroundStyle(.white.opacity(0.82)).lineLimit(2)
                    }
                    if let progress = item.progress { StudioProgressLine(fraction: progress) }
                }
                .multilineTextAlignment(.leading)
                .padding(14)
            }
            .contentShape(Rectangle())
    }

    /// Which of the four is shown; a tap on one opens it.
    private func strokes(_ top: OnNow.Playing) -> some View {
        HStack(spacing: 0) {
            ForEach(Array(page.top.enumerated()), id: \.element.id) { index, item in
                Button { withAnimation(.studioBase) { shown = item.id } } label: {
                    Capsule().fill(.white.opacity(item.id == top.id ? 1 : 0.4)).frame(width: 18, height: 3)
                        .frame(width: 26, height: 44).contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Programme \(index + 1) of \(page.top.count)")
                .accessibilityAddTraits(item.id == top.id ? .isSelected : [])
            }
        }
        .padding(.trailing, 8)
    }

    // MARK: Lists

    @ViewBuilder private var beside: some View {
        if !page.beside.isEmpty {
            VStack(alignment: .leading, spacing: 4) {
                Text("Also on now").font(.studio(Studio.sectionSize, .semibold)).foregroundStyle(Color.ink).accessibilityAddTraits(.isHeader)
                ForEach(page.beside) { item in
                    Button { play(item, page.lead) } label: { line(item) }
                        .buttonStyle(StudioDimStyle())
                        .contextMenu { Button("Channel details", systemImage: "info.circle") { details(item, page.lead) } }
                }
            }
        }
    }

    private func line(_ item: OnNow.Playing) -> some View {
        HStack(spacing: 14) {
            ChannelLogo(url: logo(item.channel), name: item.label.name, size: 44, width: 62)
            VStack(alignment: .leading, spacing: 3) {
                Text(item.current?.title ?? page.name(item.label)).font(.studio(Studio.bodySize, .medium)).foregroundStyle(Color.ink).lineLimit(1)
                if item.current != nil { Text(page.name(item.label)).font(.studio(Studio.metaSize)).foregroundStyle(Color.inkMuted).lineLimit(1) }
            }
            Spacer(minLength: 0)
            if let current = item.current {
                VStack(alignment: .trailing, spacing: 6) {
                    Text(OnNow.left(current, at: now)).font(.studio(Studio.metaSize)).monospacedDigit().foregroundStyle(Color.inkMuted).fixedSize()
                    LiveProgressBar(value: item.progress).frame(width: 56)
                }
            }
        }
        .frame(minHeight: 60)
        .contentShape(Rectangle())
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(.isButton)
    }

    private var soon: some View {
        VStack(alignment: .leading, spacing: 12) {
            StudioSectionTitle("Starting soon")
            ScrollView(.horizontal, showsIndicators: false) {
                LazyHStack(alignment: .top, spacing: 22) {
                    ForEach(page.soon) { soon in
                        Button { details(soon.item, page.soon.map(\.item)) } label: {
                            VStack(alignment: .leading, spacing: 4) {
                                HStack(spacing: 6) {
                                    Text(clock(soon.programme.start)).fontWeight(.semibold).foregroundStyle(Color.ink)
                                    Text(OnNow.until(soon.programme.start, at: now)).foregroundStyle(Color.inkMuted)
                                }
                                .font(.studio(Studio.metaSize)).monospacedDigit()
                                Text(soon.programme.title).font(.studio(Studio.bodySize, .medium)).foregroundStyle(Color.ink).lineLimit(1)
                                Text(page.name(soon.item.label)).font(.studio(Studio.metaSize)).foregroundStyle(Color.inkMuted).lineLimit(1)
                            }
                            .frame(width: 190, alignment: .leading)
                            .frame(minHeight: 60)
                            .contentShape(Rectangle())
                        }
                        .buttonStyle(StudioDimStyle())
                    }
                }
                .padding(.horizontal, Spacing.page)
            }
        }
    }

    private func row(_ row: OnNow.Row) -> some View {
        VStack(alignment: .leading, spacing: 12) {
            StudioSectionTitle(row.kind.title)
            ScrollView(.horizontal, showsIndicators: false) {
                LazyHStack(alignment: .top, spacing: 14) {
                    ForEach(row.items) { item in
                        Button { play(item, row.items) } label: { tile(item) }
                            .buttonStyle(.pressScale)
                            .contextMenu { Button("Channel details", systemImage: "info.circle") { details(item, row.items) } }
                    }
                }
                .padding(.horizontal, Spacing.page)
            }
        }
    }

    private func tile(_ item: OnNow.Playing) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            Color.surface.frame(width: 176, height: 99)
                .overlay {
                    if let icon = item.current?.icon.flatMap(URL.init(string:)) {
                        RemoteImage(url: icon) { Color.surface }.scaledToFill()
                    } else {
                        ChannelLogo(url: logo(item.channel), name: item.label.name, size: 54, width: 96)
                    }
                }
                .clipped()
                .overlay(alignment: .bottom) { if let progress = item.progress { StudioProgressLine(fraction: progress).padding(8) } }
                .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
            VStack(alignment: .leading, spacing: 2) {
                Text(item.current?.title ?? "").font(.studio(Studio.labelSize, .medium)).foregroundStyle(Color.ink).lineLimit(1)
                Text(page.name(item.label)).font(.studio(Studio.metaSize)).foregroundStyle(Color.inkMuted).lineLimit(1)
            }
        }
        .frame(width: 176, alignment: .leading)
        .contentShape(Rectangle())
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(.isButton)
    }

    private func clock(_ date: Date) -> String { date.formatted(date: .omitted, time: .shortened) }
}

/// Holds the place of the page while the channels and the guide come in.
private struct LiveOnNowSkeleton: View {
    var body: some View {
        VStack(alignment: .leading, spacing: 24) {
            RoundedRectangle(cornerRadius: 14, style: .continuous).fill(Color.surface).aspectRatio(4.0 / 3.0, contentMode: .fit)
            ForEach(0..<4, id: \.self) { _ in RoundedRectangle(cornerRadius: 8, style: .continuous).fill(Color.surface).frame(height: 44) }
        }
        .padding(.horizontal, Spacing.page)
        .padding(.top, 14)
        .accessibilityLabel("Loading")
    }
}
