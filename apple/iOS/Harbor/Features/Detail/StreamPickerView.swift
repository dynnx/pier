import SwiftUI
import Observation

@MainActor
@Observable
final class StreamPickerModel {
    let meta: MetaItem
    let video: Video?

    private(set) var ranked: RankedStreams = .empty
    private(set) var answered = 0
    private(set) var total = 0
    private(set) var isLoading = false
    private(set) var failures: [String] = []
    private(set) var subtitles: [SubtitleTrack] = []
    private(set) var hasLoaded = false
    /// Every addon has answered or given up; subtitles may still be on their way.
    private(set) var hasAllAnswers = false
    private(set) var hasSubtitles = false
    @ObservationIgnored private(set) var answeredAddons: Set<String> = []
    @ObservationIgnored private var raw: [AddonStream] = []

    init(meta: MetaItem, video: Video?) { self.meta = meta; self.video = video }

    var pendingAddons: Int { max(total - answered, 0) }

    private func orderByOriginal(_ meta: MetaItem) async {
        guard await PlaybackBuilder.findOriginalLanguage(of: meta), !raw.isEmpty else { return }
        let result = await PlaybackBuilder.rank(raw, meta: meta, video: video)
        guard !Task.isCancelled, result.all.count >= ranked.all.count else { return }
        withAnimation(.harbor(0.3)) { ranked = result }
    }

    func load() async {
        guard !isLoading else { return }
        isLoading = true
        // Left half way (another tab, back): the next look starts over.
        defer { isLoading = false }
        failures = []; answered = 0; answeredAddons = []; hasAllAnswers = false; hasSubtitles = false
        let meta = await TMDB.withIMDb(meta)
        let target = PlaybackBuilder.streamTarget(meta: meta, video: video)
        total = AddonStore.shared.streamSourceCount(type: target.type, id: target.id, meta: meta, video: video)
        raw = PlaybackBuilder.embeddedStreams(meta: meta, video: video)
        if !raw.isEmpty { ranked = await PlaybackBuilder.rank(raw, meta: meta, video: video) }

        async let subs: Void = loadSubtitles(type: target.type, id: target.id)
        // What the title was made in may come after the first sources: then they are put in order once more.
        async let original: Void = orderByOriginal(meta)
        for await batch in AddonStore.shared.streams(type: target.type, id: target.id, meta: meta, video: video) {
            answered += 1
            answeredAddons.insert(batch.addon.manifest.id)
            if let e = batch.error { failures.append("\(batch.addon.manifest.name): \(e)") }
            guard !batch.streams.isEmpty else { continue }
            raw += batch.streams
            let result = await PlaybackBuilder.rank(raw, meta: meta, video: video)
            guard !Task.isCancelled else { return }
            withAnimation(.harbor(0.3)) { ranked = result }
        }
        await original
        guard !Task.isCancelled else { return }
        hasAllAnswers = true
        await subs
        hasLoaded = true
    }

    private func loadSubtitles(type: String, id: String) async {
        subtitles = await AddonStore.shared.subtitles(type: type, id: id)
        hasSubtitles = true
    }
}

struct StreamPickerView: View {
    @Environment(\.dynamicTypeSize) private var typeSize
    let route: StreamRoute
    @State private var model: StreamPickerModel
    @State private var tier: StreamTier?
    @State private var showRejected = false
    @State private var resolvingId: String?
    @State private var resolving: Task<Void, Never>?
    @State private var alert: String?
    @State private var alertLeadsToSettings = false
    /// The torrent that waits for an OK: others in it see the device's address.
    @State private var askingFor: ScoredStream?
    /// The torrent debrid didn't play, and why.
    @State private var stopped: (stream: ScoredStream, why: DebridStop)?
    /// Finding the best source and starting it, with the title's art instead of the list.
    @State private var isFinding: Bool
    @State private var findingStatus = "Finding the best source"
    /// The video was started for the user, who hasn't seen the list.
    @State private var didAutoPlay = false
    /// Why the list is shown although the best source should have started.
    @State private var problem: String?
    /// The stream the user picked, remembered for the show's other episodes once it has played.
    @State private var picked: ScoredStream?
    @State private var startOver = false
    @State private var downloadNotice: StreamDownloadNotice?
    @State private var asksFilter = false
    /// The filter is off, or another profile is wanted: done once the sheet is gone.
    @State private var afterFilter: (() -> Void)?
    /// Studio: only streams of this addon.
    @State private var source: String?
    /// Only torrents or online streams, and only one language.
    @State private var choice = SourceChoice()
    @State private var asksLanguage = false
    @Environment(\.openURL) private var openURL
    @Environment(AppRouter.self) private var router
    @Environment(\.dismiss) private var dismiss

    init(route: StreamRoute, startOver: Bool = false, asksFilter: Bool = false) {
        self.route = route
        _model = State(initialValue: StreamPickerModel(meta: route.meta, video: route.video))
        _startOver = State(initialValue: startOver)
        _asksFilter = State(initialValue: asksFilter)
        _isFinding = State(initialValue: route.autoPlay && AppSettings.shared.autoPlayBestStream)
    }

    private var visible: [ScoredStream] {
        guard tier != nil || choice.isSet else { return model.ranked.all }
        return model.ranked.all.filter { (tier == nil || $0.tier == tier) && choice.holds($0.parsed.origin, $0.parsed.voice, model.ranked.wish) }
    }

    /// Both kinds are there, so one can be left out.
    private var offersKinds: Bool {
        choice.kind != .all || (model.ranked.all.contains { $0.parsed.origin.isOnline } && model.ranked.all.contains { !$0.parsed.origin.isOnline })
    }
    private var kinds: some View {
        HarborSegments("Kind of source", selection: Binding(get: { choice.kind }, set: { new in withAnimation(.harbor()) { choice.kind = new } }),
                       options: SourceKind.allCases.map { ($0, $0.title) })
    }
    private var languageButton: some View {
        Button { asksLanguage = true } label: {
            StudioMenuLabel(title: choice.language.map { LanguageBook.name($0) } ?? "Any language", isActive: choice.language != nil)
        }
        .buttonStyle(.plain)
        .accessibilityLabel("Language")
        .accessibilityValue(choice.language.map { LanguageBook.name($0) } ?? "Any language")
    }
    /// Nothing of what was picked is there.
    private var noMatch: some View {
        VStack(spacing: 10) {
            Text(choice.language.map { "Not found in \(LanguageBook.name($0))." } ?? "No streams match these filters.")
                .font(.studio(Studio.labelSize)).foregroundStyle(Color.inkMuted)
            Button(choice.language == nil ? "Show all" : "Any language") {
                withAnimation(.harbor()) { if choice.language != nil { choice.language = nil } else { (tier, source, choice) = (nil, nil, SourceChoice()) } }
            }
            .font(.studio(Studio.labelSize, .medium)).tint(Color.ink).frame(minHeight: 44)
        }
        .frame(maxWidth: .infinity).padding(.vertical, 50)
    }
    private func isOther(_ s: ScoredStream) -> Bool { choice.language == nil && model.ranked.wish.isOther(s.parsed.voice) }

    var body: some View {
        Group {
            if isFinding {
                FindingSourceView(meta: route.meta, video: route.video, status: TorrentEngine.shared.findingLine ?? findingStatus,
                                  choose: { showList() }, cancel: { dismiss() })
            } else {
                ScrollView {
                    if Studio.on { studio } else { classic }
                }
                .transition(.opacity)
            }
        }
        .harborBackground()
        .navigationTitle(isFinding ? "" : "Streams")
        .navigationBarTitleDisplayMode(.inline)
        .task { await model.load() }
        // Gone back while a stream was still being opened: it must not start on another page.
        .onDisappear { resolving?.cancel() }
        .task(id: isFinding) { if isFinding { await findAndPlay() } }
        .onChange(of: PlayerPresenter.shared.current?.id) { old, new in if old != nil, new == nil { playerClosed() } }
        .alert(NothingStarts.title(over: alert, usual: "Can't play this stream"), isPresented: Binding(get: { alert != nil }, set: { if !$0 { alert = nil } })) {
            if alertLeadsToSettings {
                Button("Open Settings") { router.sheet = .settings }
            }
            Button("OK", role: .cancel) {}
        } message: { Text(alert ?? "") }
        .alert("Play this torrent?", isPresented: Binding(get: { askingFor != nil }, set: { if !$0 { askingFor = nil } }),
               presenting: askingFor) { stream in
            Button("Play") { TorrentEngine.agree(); play(stream) }
            Button("Cancel", role: .cancel) {}
        } message: { _ in Text(TorrentEngine.notice) }
        .streamDownloadNotice($downloadNotice)
        .sheet(isPresented: $asksFilter, onDismiss: { afterFilter?(); afterFilter = nil }) { filterQuestion }
        .onChange(of: ProfileStore.shared.generation) { asksFilter = false; askingFor = nil; source = nil; choice = SourceChoice() }
        .sheet(isPresented: $asksLanguage) {
            SourceLanguagePicker(found: SourceChoice.found(model.ranked.all.map(\.parsed.voice), model.ranked.wish), selection: $choice.language)
        }
        .overlay {
            if let stopped {
                DebridStopCard(stop: stopped.why, inVideo: false, isBusy: resolvingId != nil,
                               again: { play(stopped.stream) }, other: { self.stopped = nil },
                               without: { play(stopped.stream, withoutDebrid: true) }, close: { self.stopped = nil })
                    .transition(.opacity)
            }
        }
        .animation(.easeInOut(duration: 0.2), value: stopped?.why)
    }

    /// The settings that would play it are locked for a child, so no button leads there (BUG 664).
    static func offersSettings(for error: Error) -> Bool {
        if case StreamResolveError.needsStreamingServer = error { return !KidsGate.isActive }
        return false
    }

    /// A child is told which help there is for a kind of source that never plays here, and nothing about any other fault.
    static func alertWords(for error: Error) -> String {
        if case StreamResolveError.askAGrownUp = error { return error.plainWords }
        return NothingStarts.words(for: error)
    }
    /// The line over the list when nothing started by itself.
    static func problemWords(_ problem: String?) -> String? { problem != nil && KidsGate.isActive ? NothingStarts.line : problem }

    private var noAddons: some View {
        let note = KidsGate.sourceNote
        return EmptyStateView(symbol: "puzzlepiece.extension", title: note == nil ? "No stream add-ons yet" : "Nothing to show yet",
                              message: note ?? "Pier ships no sources of its own. Install a stream add-on you're authorized to use and its streams will show up here.",
                              actionTitle: note == nil ? "Open Add-ons" : nil) { router.sheet = .addons }
            .frame(minHeight: 380)
    }

    private var classic: some View {
        let store = AddonStore.shared
        return LazyVStack(alignment: .leading, spacing: 10) {
            header
            problemLine
            if !store.hasAnyStreamAddon && model.ranked.all.isEmpty {
                noAddons
            } else if showsNoList && model.isLoading {
                ForEach(0..<6, id: \.self) { _ in Skeleton().frame(height: 86) }
            } else if showsNoList && model.hasLoaded {
                nothingFound
            } else {
                if offersKinds { kinds }
                tierBar
                if let resumeAt {
                    HarborSegments("Start", selection: $startOver, options: [(false, "Resume at \(resumeAt.clockString)"), (true, "Start over")])
                }
                if tier == nil, !choice.isSet, let best = model.ranked.primary {
                    StreamRow(stream: best, isBest: true, isResolving: resolvingId == best.id, saysWhy: !(KidsGate.isActive && problem != nil)) { play(best) }
                        .streamDownloadMenu(best, media: route, play: { play(best) }, download: { download(best) })
                }
                if visible.isEmpty { noMatch }
                let listed = visible.filter { tier != nil || choice.isSet || $0.id != model.ranked.primary?.id }
                let firstOther = listed.first(where: isOther)?.id
                ForEach(listed) { s in
                    if s.id == firstOther { studioSource("Other languages", detail: "") }
                    StreamRow(stream: s, isBest: false, isResolving: resolvingId == s.id, saysWhy: !(KidsGate.isActive && problem != nil)) { play(s) }
                        .streamDownloadMenu(s, media: route, play: { play(s) }, download: { download(s) })
                }
            }
            if Self.listsHidden(model.ranked) { rejectedSection }
            if !model.failures.isEmpty && model.hasLoaded && !KidsGate.isActive {
                Text(model.failures.joined(separator: "\n"))
                    .font(.steady(12)).foregroundStyle(Color.inkSubtle)
                    .padding(.top, 6)
            }
        }
        .padding(.horizontal, Spacing.page)
        .padding(.bottom, 28)
    }

    // MARK: Studio

    private struct SourceGroup: Identifiable { var id: String; var streams: [ScoredStream] }

    /// The heading a stream stands under: its addon. A child isn't told which one, so everything is one list (BUG 757).
    static func groupName(_ s: ScoredStream) -> String { KidsGate.isActive ? "" : s.stream.addonName }
    /// The streams that pass the filters under their addon, the addon with the best one first.
    private var groups: [SourceGroup] {
        var order: [String] = [], found: [String: [ScoredStream]] = [:]
        var others: [ScoredStream] = []
        for s in visible where (source == nil || Self.groupName(s) == source) && !(showsBest && s.id == model.ranked.primary?.id) {
            if isOther(s) { others.append(s); continue }
            let name = Self.groupName(s)
            if found[name] == nil { order.append(name) }
            found[name, default: []].append(s)
        }
        return order.map { SourceGroup(id: $0, streams: found[$0] ?? []) } + (others.isEmpty ? [] : [SourceGroup(id: Self.others, streams: others)])
    }
    /// The heading of what is in none of their languages.
    private static let others = "\u{1}others"
    private var sources: [String] {
        var seen = Set<String>()
        return model.ranked.all.map { Self.groupName($0) }.filter { seen.insert($0).inserted }
    }
    private var showsBest: Bool { tier == nil && source == nil && !choice.isSet }

    private var studio: some View {
        LazyVStack(alignment: .leading, spacing: 0) {
            studioHeader
            problemLine
            if !AddonStore.shared.hasAnyStreamAddon && model.ranked.all.isEmpty {
                noAddons
            } else if showsNoList && model.isLoading {
                ForEach(0..<7, id: \.self) { _ in studioSkeleton }
            } else if showsNoList && model.hasLoaded {
                nothingFound
            } else {
                if offersKinds { kinds.padding(.top, 2).padding(.bottom, 8) }
                studioFilters
                if let resumeAt {
                    HarborSegments("Start", selection: $startOver, options: [(false, "Resume at \(resumeAt.clockString)"), (true, "Start over")])
                        .padding(.top, 6)
                }
                if showsBest, let best = model.ranked.primary {
                    studioSource("Best match", detail: Self.groupName(best))
                    row(best, isFirst: true)
                }
                ForEach(groups) { group in
                    if group.id == Self.others {
                        studioSource("Other languages", detail: "\(group.streams.count)")
                    } else if !KidsGate.isActive {
                        studioSource(group.id.nilIfEmpty ?? "Other", detail: "\(group.streams.count)")
                    } else if showsBest {
                        studioSource("More", detail: "")
                    }
                    ForEach(group.streams) { s in row(s, isFirst: s.id == group.streams.first?.id) }
                }
                if groups.isEmpty, !showsBest {
                    noMatch
                }
            }
            if Self.listsHidden(model.ranked) { rejectedSection }
            if !model.failures.isEmpty && model.hasLoaded && !KidsGate.isActive {
                Text(model.failures.joined(separator: "\n")).font(.studio(12)).foregroundStyle(Color.inkSubtle).padding(.top, 10)
            }
        }
        .padding(.horizontal, Spacing.page)
        .padding(.bottom, 28)
    }

    private func row(_ s: ScoredStream, isFirst: Bool) -> some View {
        StreamRow(stream: s, isBest: showsBest && s.id == model.ranked.primary?.id, isResolving: resolvingId == s.id, saysWhy: !(KidsGate.isActive && problem != nil)) { play(s) }
            .streamDownloadMenu(s, media: route, play: { play(s) }, download: { download(s) })
            .overlay(alignment: .top) { if !isFirst { Rectangle().fill(Color.edgeSoft).frame(height: 1) } }
    }

    private func studioSource(_ title: String, detail: String) -> some View {
        let isLarge = typeSize.isAccessibilitySize
        // The largest text gives each its own line.
        let layout = isLarge ? AnyLayout(VStackLayout(alignment: .leading, spacing: 2)) : AnyLayout(HStackLayout(alignment: .firstTextBaseline, spacing: 8))
        return layout {
            WholeWords(title, studio: 16, .semibold).foregroundStyle(Color.ink)
            if !detail.isEmpty { WholeWords(detail, studio: Studio.metaSize).foregroundStyle(Color.inkSubtle).monospacedDigit() }
        }
        .lineLimit(isLarge ? nil : 1)
        .padding(.top, 22).padding(.bottom, 4)
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(.isHeader)
    }

    private var studioHeader: some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(route.meta.name).font(.studio(Studio.titleSize, .semibold)).foregroundStyle(Color.ink).lineLimit(2).minimumScaleFactor(0.8)
                .accessibilityAddTraits(.isHeader)
            if let v = route.video {
                Text([v.episodeTag?.replacingOccurrences(of: " · ", with: " "), v.title].compactMap { $0 }.joined(separator: ", "))
                    .font(.studio(Studio.labelSize)).foregroundStyle(Color.inkMuted).lineLimit(2)
            }
            HStack(spacing: 8) {
                if model.isLoading {
                    ProgressView().controlSize(.small).tint(.inkMuted)
                    Text(Self.loadingLine(answered: model.answered, of: model.total, listed: !showsNoList)).contentTransition(.numericText())
                } else if model.hasLoaded, !Self.childFindsNothing(model.ranked) {
                    let n = model.ranked.all.count
                    if n > 0 { Text("\(n) stream\(n == 1 ? "" : "s"), best first") }
                }
            }
            .font(.studio(Studio.metaSize)).foregroundStyle(Color.inkSubtle)
            .frame(minHeight: 22)
        }
        .padding(.top, 8).padding(.bottom, 6)
    }

    private var studioFilters: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 8) {
                if sources.count > 1 {
                    Menu {
                        Picker("Source", selection: Binding(get: { source }, set: { new in withAnimation(.studioBase) { source = new } })) {
                            Text("All sources").tag(String?.none)
                            ForEach(sources, id: \.self) { Text($0).tag(Optional($0)) }
                        }
                    } label: { StudioMenuLabel(title: source ?? "All sources", isActive: source != nil) }
                    .accessibilityLabel("Source")
                    .accessibilityValue(source ?? "All sources")
                }
                languageButton
                if model.ranked.byTier.count > 1 {
                    Chip(title: "All", isSelected: tier == nil) { withAnimation(.studioBase) { tier = nil } }
                    ForEach(model.ranked.byTier, id: \.tier) { group in
                        Chip(title: "\(group.tier.label)  \(group.streams.count)", isSelected: tier == group.tier) {
                            withAnimation(.studioBase) { tier = group.tier }
                        }
                    }
                }
            }
        }
        .scrollClipDisabled()
    }

    private var studioSkeleton: some View {
        HStack(alignment: .top, spacing: 14) {
            Skeleton(radius: 4).frame(width: 44, height: 16)
            VStack(alignment: .leading, spacing: 9) {
                Skeleton(radius: 4).frame(width: 170, height: 13)
                Skeleton(radius: 4).frame(width: 120, height: 11)
            }
            Spacer(minLength: 0)
        }
        .padding(.vertical, 16)
    }

    /// Saves a direct stream for offline viewing (long-press → Download).
    private func download(_ s: ScoredStream) {
        Haptics.tap()
        downloadNotice = StreamDownloadNotice(text: "Preparing download…", isWorking: true)
        Task {
            do {
                try await DownloadStore.shared.enqueue(meta: route.meta, video: route.video, stream: s.stream,
                                                       quality: s.headline, sizeHint: s.parsed.size,
                                                       subtitles: model.subtitles)
                Haptics.success()
                downloadNotice = StreamDownloadNotice(text: "Download started. Find it in Downloads.")
            } catch is CancellationError {
                downloadNotice = nil
            } catch {
                Haptics.warn()
                downloadNotice = StreamDownloadNotice(text: DownloadTrouble.words(for: error), isFailure: true)
            }
        }
    }

    /// What was hidden is a grown-up's to look at (BUG 726).
    static func listsHidden(_ ranked: RankedStreams) -> Bool { !KidsGate.isActive && !ranked.rejected.isEmpty }
    static let childsNothing = (title: "None of these can be played here", message: "Ask a grown-up.")
    /// A child whose sources were all hidden, or can't be played here, is told only that: a list to pick from would say it
    /// again on every row (BUG 849).
    static func childFindsNothing(_ ranked: RankedStreams) -> Bool {
        KidsGate.isActive && !(ranked.all.isEmpty && ranked.rejected.isEmpty) && !ranked.all.contains { StreamRow.plays($0.stream) }
    }
    /// Nothing to pick from.
    private var showsNoList: Bool { model.ranked.all.isEmpty || Self.childFindsNothing(model.ranked) }
    /// Without the saved filter there would be something to play. The filter is the last rule, so what it hid passed all others.
    static func filterHidesAll(_ ranked: RankedStreams) -> Bool { childFindsNothing(ranked) && ranked.rejected.contains { $0.reason == "custom-filter" } }

    @ViewBuilder private var nothingFound: some View {
        if Self.childFindsNothing(model.ranked) {
            EmptyStateView(symbol: "lock", title: Self.childsNothing.title, message: Self.childsNothing.message,
                           actionTitle: Self.filterHidesAll(model.ranked) ? "Turn off the filter" : nil) {
                if KidsGate.door == .open { turnOffFilter() } else { asksFilter = true }
            }
            .frame(minHeight: 340)
        } else {
            let words = Self.emptyWords(model.ranked)
            EmptyStateView(symbol: "exclamationmark.magnifyingglass", title: words.title,
                           message: words.message, actionTitle: "Try again") { Task { await model.load() } }
                .frame(minHeight: 340)
        }
    }

    private func turnOffFilter() {
        ProfileStore.shared.turnOffChildsFilter()
        problem = nil
        Task { await model.load() }
    }

    /// Settings are a grown-up's, so this asks like they do.
    @ViewBuilder private var filterQuestion: some View {
        let store = ProfileStore.shared
        if KidsGate.door == .pin {
            ProfilePinSheet(title: "Turn off the filter", note: store.grownUpPinNote(), check: store.checkGrownUpPin, wait: store.grownUpPinWait,
                            button: "Turn off") {
                let child = store.activeID
                afterFilter = { if store.activeID == child { turnOffFilter() } }
            }
        } else {
            NavigationStack {
                EmptyStateView(symbol: "lock.fill", title: "This page is locked", message: "Ask a grown-up to switch profiles.", actionTitle: "Switch profile") {
                    afterFilter = { withAnimation(.harbor()) { store.isPicking = true } }
                    asksFilter = false
                }
                .frame(maxWidth: .infinity, maxHeight: .infinity)
                .harborBackground()
                .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Cancel") { asksFilter = false } } }
            }
            .tint(Color.accent)
        }
    }

    /// A child reads nothing about add-ons (BUG 757).
    static func emptyWords(_ ranked: RankedStreams) -> (title: String, message: String) {
        if KidsGate.isActive { return (NothingStarts.title, NothingStarts.message) }
        return ("No streams found", ranked.rejected.isEmpty
            ? "None of your add-ons returned a stream for this title. It may not be released yet, or your add-ons don't cover it."
            : "Every result was filtered out as a fake or mismatch. You can review the hidden results below.")
    }

    /// Under the title while sources come in. A child isn't told how many add-ons there are.
    static func loadingLine(answered: Int, of total: Int, listed: Bool = false) -> String {
        if KidsGate.isActive { return listed ? "Looking for more…" : "Opening…" }
        return total == 0 ? "Checking add-ons…" : "\(answered) of \(total) add-ons answered"
    }

    private var header: some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(route.meta.name)
                .font(.display(24, weight: .medium)).foregroundStyle(Color.ink).lineLimit(2)
            if let v = route.video {
                Text([v.episodeTag, v.title].compactMap { $0 }.joined(separator: " — "))
                    .font(.steady(15)).foregroundStyle(Color.inkMuted).modifier(UsualLines(2))
            }
            HStack(spacing: 8) {
                if model.isLoading {
                    ProgressView().controlSize(.small).tint(.inkMuted)
                    Text(Self.loadingLine(answered: model.answered, of: model.total, listed: !showsNoList))
                } else if model.hasLoaded, !Self.childFindsNothing(model.ranked) {
                    let n = model.ranked.all.count
                    Text("\(n) stream\(n == 1 ? "" : "s"), best first")
                }
            }
            .font(.steady(13)).foregroundStyle(Color.inkSubtle)
            .padding(.top, 2)
            .frame(minHeight: 20)
        }
        .padding(.top, 8).padding(.bottom, 4)
    }

    private var tierBar: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 8) {
                languageButton
                if model.ranked.byTier.count > 1 {
                    Chip(title: "All", isSelected: tier == nil) { withAnimation(.harbor()) { tier = nil } }
                    ForEach(model.ranked.byTier, id: \.tier) { group in
                        Chip(title: "\(group.tier.label) · \(group.streams.count)", isSelected: tier == group.tier) {
                            withAnimation(.harbor()) { tier = group.tier }
                        }
                    }
                }
            }
        }
        .scrollClipDisabled()
    }

    private var rejectedSection: some View {
        VStack(alignment: .leading, spacing: 8) {
            Button {
                withAnimation(.harbor()) { showRejected.toggle() }
            } label: {
                HStack {
                    Image(systemName: "shield.lefthalf.filled")
                    Text("\(model.ranked.rejected.count) hidden as fake or mismatched")
                    Spacer()
                    Image(systemName: "chevron.down").rotationEffect(.degrees(showRejected ? 180 : 0))
                }
                .font(.steady(14, .medium))
                .foregroundStyle(Color.inkMuted)
                .frame(minHeight: 44)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            if showRejected {
                ForEach(model.ranked.rejected) { r in
                    VStack(alignment: .leading, spacing: 3) {
                        Text(r.reason).font(.steady(12, Studio.on ? .medium : .semibold)).foregroundStyle(Color.danger)
                        Text(r.parsed.stream.fullText)
                            .font(.steady(12)).foregroundStyle(Color.inkSubtle).lineLimit(3)
                    }
                    .padding(12)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .modifier(RejectedCard())
                }
            }
        }
        .padding(.top, 10)
    }

    /// Where this title was left, when it can be resumed.
    private var resumeAt: Double? {
        guard AppSettings.shared.resumePlayback else { return nil }
        let media = PlaybackBuilder.mediaRef(meta: route.meta, video: route.video)
        return LibraryStore.shared.resumePoint(metaId: route.meta.id, videoId: media.videoId)?.position
    }

    @ViewBuilder private var problemLine: some View {
        if let problem, !Self.childFindsNothing(model.ranked) {
            Text(problem).font(Studio.on ? .studio(Studio.labelSize) : .steady(14)).foregroundStyle(Color.ink)
                .fixedSize(horizontal: false, vertical: true)
                .padding(.vertical, 6)
        }
        if resolvingId != nil, let finding = TorrentEngine.shared.findingLine {
            Text(finding).font(Studio.on ? .studio(Studio.labelSize) : .steady(14)).monospacedDigit()
                .foregroundStyle(Color.inkMuted)
                .padding(.vertical, 6)
        }
    }

    // MARK: Playing the best source

    private func showList(because problem: String? = nil) {
        didAutoPlay = false
        self.problem = Self.problemWords(problem)
        withAnimation(.harbor(0.3)) { isFinding = false }
    }

    /// Starts the best source, then the next good ones when it doesn't open. The list only comes up when none does.
    private func findAndPlay() async {
        // Back from the video, or something else plays already: never start it again.
        guard !didAutoPlay else { return }
        if PlayerPresenter.shared.current != nil { didAutoPlay = true; return }
        let favorite = route.video == nil ? nil : PlaybackBuilder.favorite(of: route.meta.id)
        var tried: Set<String> = []
        var first: (stream: ScoredStream, why: DebridStop)?
        var torrents = true
        while let pick = await model.autoPick(favorite: favorite, tried: tried, torrents: torrents && first?.why.isDown != true) {
            tried.insert(pick.id)
            await model.waitForSubtitles()
            do {
                let request = try await PlaybackBuilder.request(meta: route.meta, video: route.video, pick: pick, ranked: model.ranked,
                                                                subtitles: model.subtitles, startOver: startOver, from: model)
                guard !Task.isCancelled, isFinding else { return }
                // Nothing starts then, and more time may come: the list is there to pick from.
                if KidsClock.shared.blocks { return showList() }
                didAutoPlay = true
                // Nobody pressed anything for this one, so it never takes the place of a video that started meanwhile.
                if PlayerPresenter.shared.current == nil { PlayerPresenter.shared.play(request, automatic: true) }
                return
            } catch {
                guard !Task.isCancelled else { return }
                if case TorrentEngine.Problem.needsConsent = error {
                    guard isFinding else { return }
                    showList()
                    askingFor = pick
                    return
                }
                // The other torrents need the same yes from a grown-up.
                if case TorrentEngine.Problem.needsGrownUp = error { torrents = false }
                if let why = error as? DebridStop, first == nil { first = (pick, why) }
                if !AppSettings.shared.tryNextSourceOnFail || tried.count >= 5 { break }
                findingStatus = "Trying another source"
            }
        }
        guard !Task.isCancelled, isFinding else { return }
        if let first {
            _ = DebridStore.shared.takeNotice()     // the card says it
            showList()
            stopped = first
            return
        }
        showList(because: DebridStore.shared.takeNotice() ?? model.autoPlayProblem(tried: tried.count))
    }

    /// Goes back to where Play was pressed, unless the user was choosing from the list.
    private func playerClosed() {
        if let picked, route.video != nil, !PlayerPresenter.shared.lastFailed, AppSettings.shared.keepSameSource {
            LibraryStore.shared.rememberSource(metaId: route.meta.id, bingeGroup: picked.stream.behaviorHints?.bingeGroup, addonId: picked.stream.addonId)
        }
        picked = nil
        guard didAutoPlay else { return }
        if PlayerPresenter.shared.lastFailed {
            showList(because: "The video couldn't be played, so pick another source.")
        } else {
            var quietly = Transaction()
            quietly.disablesAnimations = true
            withTransaction(quietly) { dismiss() }
        }
    }

    private func play(_ s: ScoredStream, withoutDebrid: Bool = false) {
        guard resolvingId == nil else { return }
        resolvingId = s.id
        Haptics.tap()
        resolving = Task {
            defer { resolvingId = nil }
            do {
                let req = try await PlaybackBuilder.request(meta: route.meta, video: route.video, pick: s,
                                                            ranked: model.ranked, subtitles: model.subtitles, withoutDebrid: withoutDebrid,
                                                            startOver: startOver, from: model)
                try Task.checkCancellation()
                picked = s
                problem = nil
                stopped = nil
                PlayerPresenter.shared.play(req)
            } catch StreamResolveError.external(let url) {
                openURL(url)
            } catch TorrentEngine.Problem.needsConsent {
                askingFor = s
            } catch let why as DebridStop {
                Haptics.warn()
                _ = DebridStore.shared.takeNotice()     // the card says it
                stopped = (s, why)
            } catch is CancellationError {
            } catch {
                guard !Task.isCancelled else { return }
                Haptics.warn()
                _ = DebridStore.shared.takeNotice()
                stopped = nil
                alertLeadsToSettings = Self.offersSettings(for: error)
                alert = Self.alertWords(for: error)
            }
        }
    }
}

/// The card of one hidden result.
private struct RejectedCard: ViewModifier {
    @ViewBuilder func body(content: Content) -> some View {
        if Studio.on { content.studioGroup(radius: 10) } else { content.harborCard(radius: Radius.md) }
    }
}

struct StreamRow: View {
    /// Under a source that nothing here can play. What to set up is a grown-up's (BUG 747).
    static var cannotPlay: String { KidsGate.isActive ? NothingStarts.message : "Torrents are off" }

    /// The line under the badges.
    static func detail(_ s: ScoredStream) -> String { s.detailLine(forChild: KidsGate.isActive) }
    /// The file, or without a file name the add-on's own text. Not for a child: both name sites, groups and services (BUG 757, 801).
    static func fileName(_ s: AddonStream) -> String? {
        KidsGate.isActive ? nil : (s.behaviorHints?.filename ?? s.title ?? s.description)?.split(separator: "\n").first.map(String.init)?.nilIfEmpty
    }

    let stream: ScoredStream
    var isBest: Bool
    var isResolving: Bool
    /// Off for a child where the line over the list already says to ask a grown-up (BUG 849).
    var saysWhy = true
    var action: () -> Void
    @Environment(\.dynamicTypeSize) private var typeSize

    /// What VoiceOver reads.
    var spoken: String { "\(isBest ? "Best match. " : "")\(stream.headline). \(Self.detail(stream))\(stream.isCached ? ". Instant" : "")" }

    static func plays(_ s: AddonStream) -> Bool { PlaybackBuilder.canTry(s) || s.ytId != nil || s.externalUrl != nil }
    private var playable: Bool { Self.plays(stream.stream) }

    private var tierTint: Color {
        switch stream.tier {
        case .uhdDv, .uhdHdr, .uhd: .accent
        case .p1080Hdr, .p1080: .ink
        case .rough: .danger
        default: .inkMuted
        }
    }

    var body: some View {
        Button(action: action) {
            if typeSize.isAccessibilitySize { large } else if Studio.on { studio } else { classic }
        }
        .buttonStyle(.pressScale)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(spoken)
        .accessibilityAddTraits(.isButton)
    }

    /// At the largest text sizes: the quality and how it plays on top, and under them the words with the whole width.
    private var large: some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack(alignment: .top, spacing: 10) {
                WholeWords([stream.parsed.resolution.label, stream.parsed.hdr?.label].compactMap { $0 }.joined(separator: " "), studio: Studio.bodySize, .semibold)
                    .foregroundStyle(Studio.on ? Color.ink : tierTint)
                    .frame(maxWidth: .infinity, alignment: .leading)
                Group {
                    if isResolving {
                        ProgressView().tint(.ink)
                    } else {
                        Image(systemName: stream.isCached ? "bolt.fill" : (playable ? "play.fill" : "lock.fill")).font(.studio(14, .semibold))
                            .foregroundStyle(stream.isCached && !Studio.on ? Color.accent : Color.inkMuted)
                    }
                }
                .frame(minWidth: 28, minHeight: Studio.points(Studio.bodySize) * 1.2)
            }
            // In Studio it is the heading over the row.
            if isBest, !Studio.on { WholeWords("Best match", studio: Studio.metaSize, .bold).foregroundStyle(Color.accent) }
            let kind = studioKind, detail = Studio.on ? studioDetail : ownDetail
            if !kind.isEmpty { WholeWords(kind, studio: Studio.metaSize, .medium).foregroundStyle(Color.ink) }
            if !detail.isEmpty { WholeWords(detail, studio: Studio.metaSize).foregroundStyle(Color.inkMuted) }
            voice(Studio.metaSize)
            if let name = Self.fileName(stream.stream) {
                Text(name).font(.studio(12)).foregroundStyle(Color.inkSubtle).lineLimit(2)
            }
            if !playable, saysWhy { WholeWords(Self.cannotPlay, studio: Studio.metaSize, .medium).foregroundStyle(Color.inkMuted) }
        }
        .multilineTextAlignment(.leading)
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(Studio.on ? 0 : 12).padding(.vertical, Studio.on ? 13 : 0)
        .background(Studio.on ? Color.clear : Color.surface, in: RoundedRectangle(cornerRadius: Radius.lg, style: .continuous))
        .overlay {
            if !Studio.on {
                RoundedRectangle(cornerRadius: Radius.lg, style: .continuous)
                    .strokeBorder(isBest ? Color.accent.opacity(0.6) : Color.edgeSoft, lineWidth: isBest ? 1.5 : 1)
            }
        }
        .opacity(playable ? 1 : 0.6)
        .contentShape(Rectangle())
    }

    private var classic: some View {
        HStack(alignment: .top, spacing: 12) {
            VStack(spacing: 2) {
                Text(stream.parsed.resolution.label)
                    .font(.system(size: 15, weight: .heavy)).foregroundStyle(tierTint)
                if let hdr = stream.parsed.hdr {
                    Text(hdr.label).font(.system(size: 9.5, weight: .bold)).foregroundStyle(Color.inkMuted)
                }
            }
            .frame(width: 58, height: 52)
            .background(Color.elevated, in: RoundedRectangle(cornerRadius: Radius.md, style: .continuous))

            VStack(alignment: .leading, spacing: 5) {
                if isBest {
                    Label("Best match", systemImage: Studio.on ? "checkmark" : "sparkles")
                        .font(.system(size: 11.5, weight: .bold)).foregroundStyle(Color.accent)
                }
                FlowBadges(badges: stream.badges)
                let detail = ownDetail
                if !detail.isEmpty {
                    Text(WholeWords.dotsStay(detail))
                        .font(.system(size: 13, weight: .medium)).foregroundStyle(Color.inkMuted).lineLimit(2)
                }
                voice(13)
                if let name = Self.fileName(stream.stream) {
                    Text(name).font(.system(size: 11.5)).foregroundStyle(Color.inkSubtle).lineLimit(2)
                }
                if !playable, saysWhy {
                    Label(Self.cannotPlay, systemImage: KidsGate.isActive ? "lock" : "externaldrive.badge.exclamationmark")
                        .font(.system(size: 11.5, weight: .medium)).foregroundStyle(Color.inkSubtle)
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)

            Group {
                if isResolving {
                    ProgressView().tint(.ink)
                } else {
                    Image(systemName: stream.isCached ? "bolt.fill" : (playable ? "play.fill" : "lock.fill"))
                        .font(.system(size: 14, weight: .bold))
                        .foregroundStyle(stream.isCached ? Color.accent : Color.inkMuted)
                }
            }
            .frame(width: 28, height: 52)
        }
        .padding(12)
        .background(Color.surface, in: RoundedRectangle(cornerRadius: Radius.lg, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: Radius.lg, style: .continuous)
            .strokeBorder(isBest ? Color.accent.opacity(0.6) : Color.edgeSoft, lineWidth: isBest ? 1.5 : 1))
        .opacity(playable ? 1 : 0.6)
    }

    // MARK: Studio

    /// Quality as plain text on the left, what the file is in the middle, how it plays on the right.
    private var studio: some View {
        HStack(alignment: .top, spacing: 14) {
            VStack(alignment: .leading, spacing: 2) {
                Text(stream.parsed.resolution.label).font(.studio(Studio.bodySize, .semibold)).foregroundStyle(Color.ink)
                if let hdr = stream.parsed.hdr { Text(hdr.label).font(.studio(Studio.microSize)).foregroundStyle(Color.inkSubtle) }
            }
            .lineLimit(1).minimumScaleFactor(0.8)
            .frame(width: 50, alignment: .leading)

            VStack(alignment: .leading, spacing: 4) {
                let kind = studioKind, detail = studioDetail
                if !kind.isEmpty { Text(kind).font(.studio(Studio.labelSize, .medium)).foregroundStyle(Color.ink).lineLimit(1) }
                if !detail.isEmpty { Text(detail).font(.studio(Studio.metaSize)).foregroundStyle(Color.inkMuted).lineLimit(2) }
                if let name = Self.fileName(stream.stream) {
                    Text(name).font(.studio(12)).foregroundStyle(Color.inkSubtle).lineLimit(2)
                }
                if !playable, saysWhy { Text(Self.cannotPlay).font(.studio(12, .medium)).foregroundStyle(Color.inkMuted) }
            }
            .multilineTextAlignment(.leading)
            .frame(maxWidth: .infinity, alignment: .leading)

            Group {
                if isResolving {
                    ProgressView().controlSize(.small).tint(.ink)
                } else {
                    Image(systemName: stream.isCached ? "bolt.fill" : (playable ? "play" : "lock")).font(.system(size: 13, weight: .medium))
                        .foregroundStyle(stream.isCached ? Color.ink : Color.inkSubtle)
                }
            }
            .frame(width: 24, height: 20)
        }
        .padding(.vertical, 13)
        .opacity(playable ? 1 : 0.55)
        .contentShape(Rectangle())
    }

    /// Without Sub and Dub, which have a line with their drawing.
    private var ownDetail: String {
        let detail = Self.detail(stream), voice = stream.parsed.voice
        return voice.mark == nil ? detail : detail.components(separatedBy: " · ").filter { $0 != voice.line }.joined(separator: " · ")
    }
    @ViewBuilder private func voice(_ size: CGFloat) -> some View {
        if let mark = stream.parsed.voice.mark {
            HStack(spacing: 6) {
                VoiceIcon(kind: mark, size: Studio.points(size) * 1.15)
                WholeWords(stream.parsed.voice.line, studio: size, .medium)
            }
            .foregroundStyle(Color.ink)
        }
    }

    /// Everything the badges say after the resolution and HDR, as "HEVC, Atmos, 7.1, REMUX".
    private var studioKind: String {
        let words = stream.badges.dropFirst(stream.parsed.hdr == nil ? 1 : 2).joined(separator: ", ")
        // A website says nothing of its file: then it is known by its name.
        return !words.isEmpty || KidsGate.isActive || !stream.parsed.origin.isOnline ? words : SourceName.server(stream.stream.name, addon: stream.stream.addonName)
    }

    /// The detail line without the addon, which is the title over the rows.
    private var studioDetail: String {
        let addon = stream.stream.addonName.trimmingCharacters(in: .whitespacesAndNewlines)
        var parts = ownDetail.components(separatedBy: " · ")
        if !addon.isEmpty, parts.first == addon { parts.removeFirst() }
        return parts.joined(separator: ", ")
    }
}

/// Badges on one line, clipped rather than wrapped (keeps row heights stable).
struct FlowBadges: View {
    let badges: [String]
    var body: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 5) {
                ForEach(Array(badges.prefix(7).enumerated()), id: \.offset) { _, b in Badge(text: b) }
            }
        }
        .scrollDisabled(true)
        .frame(height: 20)
    }
}
